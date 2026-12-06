// World: book
// Market: live
import { test, expect } from './journey.mjs';
import { api, journeyState, otherTrader } from './stack.mjs';
import { unconfirmedAccount } from './p2p.mjs';
import { closedBarsSince, tapeWindow } from './tape.mjs';

// J-algo-dev-05, in the running app (docs/roadmap/journeys.json): a strategy's orders obey order types, sizing and risk
// settings. One test per step, titled "J-algo-dev-05 #<n>", on one TEST developer who starts signed in with a strategy
// running as a backtest (svc-quant's bar backtest) or on paper (the sandbox's paper run). Every figure is simulated;
// nothing here moves money.
//
// Each step is proven at the lowest layer that can fail: what the step names is decided by svc-quant and sent back on
// its own wire, so every test here calls svc-quant through Edge
// with the developer's own session, the calls the Quant rooms make (`apps/customer/src/features/more/Quant.tsx`,
// `features/quant/BacktestRoom.tsx`, `StrategyRisk.tsx`, `StudioSave.tsx`), and opens no page. How the rooms draw those
// answers is held by their own tests (`features/quant/orders-copy.ts`, `strategy-risk.dom.test.tsx`,
// `studio-save-incomplete.dom.test.tsx`).
const J = 'J-algo-dev-05';
const RUN_ID = process.env.JOURNEY_RUN_ID ?? `local-${Date.now().toString(36)}`;
const run = journeyState(`${J}-${RUN_ID}`);

test.describe.configure({ mode: 'default' });

const dataOf = (body) => body?.result?.data?.json ?? body?.result?.data;
const shown = (res) => `${res.status} ${JSON.stringify(res.body).slice(0, 600)}`;

/** The journey's TEST developer: registered on the first step that runs, then signed in by every step. */
async function developer() {
  let who = run.read().account;
  if (!who) {
    who = await unconfirmedAccount('jo');
    run.reset({ account: who });
  }
  const session = await api(who);
  /** A call of svc-quant, as the developer's signed-in session sends it. */
  async function quant(procedure, input, method = 'POST') {
    const res =
      method === 'GET'
        ? await session.get(`/api/quant/trpc/${procedure}?input=${encodeURIComponent(JSON.stringify(input))}`)
        : await session.post(`/api/quant/trpc/${procedure}`, input);
    return { ...res, data: dataOf(res.body) };
  }
  /** A call that must be answered, returning its data. */
  async function answered(procedure, input, method) {
    const res = await quant(procedure, input, method);
    expect(res.status, `${procedure}: ${shown(res)}`).toBe(200);
    return res.data;
  }
  /** A call that must be refused, returning the refusal's whole answer as text. */
  async function refused(procedure, input, method) {
    const res = await quant(procedure, input, method);
    expect(res.status, `${procedure} answered where it should refuse: ${shown(res)}`).not.toBe(200);
    return JSON.stringify(res.body);
  }
  return { quant, answered, refused };
}

let runs = 0;
/** One paper run of a script in the sandbox on TEST simulated cash, as the Sandbox room sends it. */
async function paperRun(dev, source, cash = '1000') {
  runs += 1;
  const result = await dev.answered('sandbox.run', {
    language: 'javascript',
    source,
    cash,
    environment: 'paper',
    presentedAs: 'paper',
    idempotencyKey: `sandbox.run:${J}:${RUN_ID}:${test.info().title.slice(0, 16)}:${runs}:${Date.now()}`,
  });
  expect(result.claimLabel).toBe('Paper — not live performance');
  return result;
}

/** The events of one order, in the order the paper book recorded them. */
function eventsOf(result, order) {
  const rows = result.events.filter((e) => e.order === order);
  const seqs = rows.map((e) => e.seq);
  expect(seqs, 'the events of one order come in the order they happened').toEqual([...seqs].sort((a, b) => a - b));
  return rows;
}
const kinds = (rows) => rows.map((e) => e.kind);

/** Signal rules on 1 minute bars of BTC/USDT, every input filled but those told otherwise. Every figure is TEST. */
function rules({ stopLoss = '', takeProfit = '', size = '0.01', slow = '2', pyramiding } = {}) {
  return {
    symbol: 'BTC/USDT',
    barSize: '1m',
    signal: { kind: 'ma_cross', average: 'sma', fast: '1', slow },
    sizing: { kind: 'quantity', value: size },
    exit: { stopLossPercent: stopLoss, takeProfitPercent: takeProfit },
    ...(pyramiding === undefined ? {} : { pyramiding }),
  };
}

/** The strategy as Studio saves it (StudioSave.tsx): signal rules, the risk block and the simulated starting cash. */
function strategyBody(name, modules) {
  return {
    name,
    blocks: [],
    modules,
    risk: { maxDrawdown: '100', maxNotional: '500', kill: '50' },
    cash: '1000',
    environment: 'paper',
    presentedAs: 'paper',
  };
}

/** Saves a new signal-rules strategy at version 1, returning its id. */
async function saveStrategy(dev, name, modules = rules()) {
  const key = `${J}:${RUN_ID}:${name}:${Date.now()}`;
  const saved = await dev.answered('studio.save', {
    ...strategyBody(name, modules),
    clientStrategyId: key,
    idempotencyKey: `studio.save:${key}`,
  });
  expect(saved.version).toBe(1);
  return saved.id;
}

/** A bar backtest of a saved strategy's version 1 on a window of the TEST tape, with no slippage and no delay. */
function backtest(dev, strategyId, window) {
  return dev.answered('backtest.start', {
    strategyId,
    strategyVersion: 1,
    cash: '1000',
    from: `${window.from}:00.000Z`,
    to: `${window.to}:00.000Z`,
    fillTiming: 'next_open',
    costs: { feeRole: 'taker', slippageBps: '0', delayBars: '0' },
  });
}

const MARK = '50000'; // the paper book's TEST mark for BTC-USD
const BELOW = '49990'; // a limit buy below it

test(`${J} #1 places a limit buy below the market from the strategy: events new, accepted, filled when the price reaches it; a quantity of zero is rejected with "quantity invalid" and the strategy sees a rejected event`, async () => {
  const dev = await developer();
  const result = await paperRun(
    dev,
    `const a = oms.limitBuy("BTC-USD", "0.01", "${BELOW}", "gtc");
const z = oms.limitBuy("BTC-USD", "0", "${BELOW}", "gtc");
console.log(z.status);
console.log(z.reason);`,
  );

  // The limit buy: placed below the market, it is new, then accepted, and fills only once the price reaches its limit.
  const first = result.events.find((e) => e.type === 'limit' && e.side === 'buy' && Number(e.qty) > 0);
  expect(first, `the paper run recorded no limit buy: ${JSON.stringify(result.events)}`).toBeTruthy();
  const order = eventsOf(result, first.order);
  expect(kinds(order)).toEqual(['new', 'accepted', 'filled']);
  const [placed, , filled] = order;
  expect(Number(placed.limit)).toBe(Number(BELOW));
  expect(Number(placed.market)).toBe(Number(MARK));
  expect(Number(BELOW)).toBeLessThan(Number(MARK));
  expect(Number(filled.price)).toBeLessThanOrEqual(Number(BELOW));
  expect(Number(filled.market)).toBeLessThanOrEqual(Number(BELOW));
  expect(result.fills).toEqual([expect.objectContaining({ side: 'buy', symbol: 'BTC-USD', qty: first.qty, price: filled.price })]);

  // Quantity zero: rejected with its reason, and the strategy itself saw the rejected event (its own log printed it).
  const zero = result.events.filter((e) => Number(e.qty) === 0);
  expect(zero).toHaveLength(1);
  expect(kinds(eventsOf(result, zero[0].order))).toEqual(['rejected']);
  expect(zero[0].reason).toBe('quantity invalid');
  expect(result.logs).toEqual(['rejected', 'quantity invalid']);
});

test(`${J} #2 cancels an order before it fills: cancel pending then cancelled, and no fill`, async () => {
  const dev = await developer();
  // A limit far below the market cannot fill before the strategy cancels it.
  const result = await paperRun(
    dev,
    `const a = oms.limitBuy("BTC-USD", "0.01", "40000", "gtc");
oms.cancel(a.id);`,
  );
  expect(result.events.length, 'the paper run recorded no order events').toBeGreaterThan(0);
  const order = eventsOf(result, result.events[0].order);
  expect(kinds(order)).toEqual(['new', 'accepted', 'cancel_pending', 'cancelled']);
  expect(result.events.filter((e) => e.kind === 'filled')).toHaveLength(0);
  expect(result.fills).toEqual([]);
  expect(result.positions.filter((p) => Number(p.qty) !== 0)).toEqual([]);
});

test(`${J} #3 attaches a take profit and a stop loss and runs a bar that hits both: the stop fills first and the result says the pessimistic rule applied`, async () => {
  test.setTimeout(20 * 60_000);
  // The TEST taker crosses both sides on each of its turns (local-test-market.mjs `crossingLegs`), so a 1 minute bar of
  // the tape spans the spread. The stack's other TEST trader also trades the book both ways every few seconds here (a
  // market buy meets the ask, a market sell the bid, the two nearly cancelling out), so the bars this run reads hold
  // trades on both sides of their open.
  const tape = await api(otherTrader());
  let tick = 0;
  async function tradeBothWays(seconds) {
    for (const until = Date.now() + seconds * 1000; Date.now() < until; tick += 1) {
      const side = tick % 2 === 0 ? 'buy' : 'sell';
      const res = await tape.post('/api/v1/orders', {
        symbol: 'BTC/USDT',
        type: 'market',
        side,
        amount: side === 'buy' ? '0.001' : '0.0009',
        clientOrderId: `${J}-tape-${RUN_ID}-${tick}`,
      });
      // The tape only feeds the bars the backtest reads; it is not what this step checks. When svc-matching is slow to
      // answer for a moment, Edge (its halt-all guard) or svc-trade refuses that one order as unavailable: the tick is
      // skipped and the tape goes on, and the backtest below still needs a bar that reached both exits.
      const momentary = ['edge.venue_halt_unavailable', 'trade.matching_unavailable'].includes(res.body?.intafacedCode ?? res.body?.code);
      expect(momentary || res.status < 300, shown(res)).toBe(true);
      // oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- the tape's own pace: one order every five seconds
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
  }
  const dev = await developer();
  // A stop loss and a take profit a thousandth of a percent either side of the entry: a TEST bar that moves at all
  // both ways from its open reaches both.
  const STOP = '0.001';
  const TARGET = '0.001';
  const strategyId = await saveStrategy(dev, 'TEST both exits', rules({ stopLoss: STOP, takeProfit: TARGET }));
  // A minute of trading both ways, then the run on the newest window, again until a held bar reached both levels (each
  // window is its own run key). Every check below is made on that run.
  const deadline = Date.now() + 12 * 60_000;
  let result;
  let both = [];
  for (;;) {
    await tradeBothWays(65);
    const window = await tapeWindow(60);
    result = await backtest(dev, strategyId, window);
    // Each exit is paired with the entry before it; a bar that reached both its stop loss and its take profit must
    // exit by the stop loss, so an exit of either kind on such a bar is collected and judged.
    const bars = new Map((await closedBarsSince(window.from)).map(([at, open, high, low]) => [at, { open, high, low }]));
    both = [];
    for (let i = 1; i < result.trades.length; i++) {
      const [entry, exit] = [result.trades[i - 1], result.trades[i]];
      if (entry.side !== 'buy' || exit.side !== 'sell' || !['stop_loss', 'take_profit'].includes(exit.reason)) continue;
      const bar = bars.get(Date.parse(exit.ts));
      if (!bar) continue;
      const entered = Number(entry.price);
      const target = entered * (1 + Number(TARGET) / 100);
      const stop = entered * (1 - Number(STOP) / 100);
      if (bar.high >= target && bar.low <= stop) both.push({ exit, stop, bar });
    }
    if (both.length || Date.now() > deadline) break;
  }
  expect(both.length, 'no bar in the window reached both the stop loss and the take profit of an open position').toBeGreaterThan(0);

  // The stop filled first: the exit on that bar is the stop loss, at the stop (or the open, had the bar gapped past
  // it), and no take-profit exit shares its bar.
  for (const { exit, stop, bar } of both) {
    expect(exit.reason, `the exit at ${exit.ts}, on a bar that reached both levels, was not the stop loss`).toBe('stop_loss');
    expect(Number(exit.price)).toBeCloseTo(bar.open <= stop ? bar.open : stop, 6);
    expect(result.trades.filter((t) => t.ts === exit.ts && t.reason === 'take_profit')).toHaveLength(0);
  }
  // The result says the pessimistic rule applied.
  expect(result.assumptions).toContain('stop_loss_first');
});

test(`${J} #4 sets pyramiding to two and adds a third entry: rejected with "limit hit"; a blank sizing rule refuses naming it`, async () => {
  const dev = await developer();
  // 10000 of TEST cash: two entries of 500 plus their fee fit, so the third is refused for pyramiding, not for cash
  // (with 1000, the second entry's fee alone would take it past the cash, #6).
  const result = await paperRun(
    dev,
    `oms.setPyramiding(2);
oms.buy("BTC-USD", "0.01");
oms.buy("BTC-USD", "0.01");
const third = oms.buy("BTC-USD", "0.01");
console.log(third.status);
console.log(third.reason);`,
    '10000',
  );
  // Two entries fill; the third is rejected with "limit hit" and adds nothing.
  expect(result.events.filter((e) => e.kind === 'filled' && e.side === 'buy')).toHaveLength(2);
  const rejected = result.events.filter((e) => e.kind === 'rejected');
  expect(rejected).toHaveLength(1);
  expect(rejected[0].reason).toBe('limit hit');
  expect(result.logs).toEqual(['rejected', 'limit hit']);
  expect(result.positions.filter((p) => p.symbol === 'BTC-USD').map((p) => Number(p.qty))).toEqual([0.02]);

  // A blank sizing rule: every other input of the rules is filled (pyramiding two included) and only the size is blank,
  // so the refusal can name nothing but the sizing rule. Nothing runs and nothing is stored.
  const blank = await dev.refused('studio.compile', { modules: rules({ size: '', pyramiding: '2' }) }, 'GET');
  expect(blank).toContain('quant.sizing_rule_unset');
  expect(blank).toContain('sizing.value is blank');
  // The same rules with the size filled compile, so the refusal was the sizing rule's alone.
  const filled = await dev.answered('studio.compile', { modules: rules({ size: '0.01', pyramiding: '2' }) }, 'GET');
  expect(filled.source.length).toBeGreaterThan(0);
});

test(`${J} #5 reverses from long three to short two: two legs, each checked; the open leg is refused when no short rule exists`, async () => {
  const dev = await developer();
  const result = await paperRun(
    dev,
    `oms.buy("BTC-USD", "3");
const r = oms.reverse("BTC-USD", "-2");
console.log(r.legs.length);`,
    '1000000',
  );
  // The reversal is two legs: close the long three, then open the short two; each leg has its own check.
  expect(result.legs).toHaveLength(2);
  const [close, open] = result.legs;
  expect(close).toMatchObject({ leg: 'close', side: 'sell', symbol: 'BTC-USD', checked: true });
  expect(Number(close.qty)).toBe(3);
  expect(open).toMatchObject({ leg: 'open', side: 'sell', symbol: 'BTC-USD', checked: true });
  expect(Number(open.qty)).toBe(2);
  // On spot paper there is no published short rule: the close leg fills, the open leg is refused naming it, and the
  // position is flat, not short.
  expect(close.outcome).toBe('filled');
  expect(open.outcome).toBe('refused');
  expect(open.reason).toBe('no short rule');
  expect(eventsOf(result, open.order).map((e) => [e.kind, e.reason])).toEqual([['rejected', 'no short rule']]);
  expect(result.logs).toEqual(['2']);
  expect(result.positions.filter((p) => p.symbol === 'BTC-USD' && Number(p.qty) !== 0)).toEqual([]);
});

test(`${J} #6 sends a buy whose notional plus fee is more than the cash: rejected with the numbers and the cash unchanged; two pending sells that together exceed the position reject the second`, async () => {
  const dev = await developer();
  // 0.01 BTC at the 50000 mark is 500 before its fee, against 100 of TEST cash.
  const short = await paperRun(dev, `const b = oms.buy("BTC-USD", "0.01");`, '100');
  const rejected = short.events.filter((e) => e.kind === 'rejected');
  expect(rejected).toHaveLength(1);
  const [refusal] = rejected;
  expect(refusal.reason).toBe('insufficient cash');
  expect(Number(refusal.notional)).toBe(500);
  expect(Number(refusal.fee)).toBeGreaterThan(0);
  expect(Number(refusal.cash)).toBe(100);
  expect(Number(refusal.notional) + Number(refusal.fee)).toBeGreaterThan(Number(refusal.cash));
  expect(short.fills).toEqual([]);
  expect(Number(short.cash)).toBe(100);

  // A position of 0.01, then two resting sells of 0.006 each: together 0.012, more than the position, so the second
  // is rejected and the first rests.
  const sells = await paperRun(
    dev,
    `oms.buy("BTC-USD", "0.01");
const s1 = oms.limitSell("BTC-USD", "0.006", "60000", "gtc");
const s2 = oms.limitSell("BTC-USD", "0.006", "60000", "gtc");
console.log(s1.status);
console.log(s2.status);`,
  );
  const orders = [...new Set(sells.events.filter((e) => e.side === 'sell').map((e) => e.order))];
  expect(orders).toHaveLength(2);
  expect(kinds(eventsOf(sells, orders[0]))).toEqual(['new', 'accepted']);
  const second = eventsOf(sells, orders[1]);
  expect(kinds(second)).toEqual(['rejected']);
  expect(second[0].reason).toBe('exceeds position');
  expect(sells.logs).toEqual(['accepted', 'rejected']);
});

test(`${J} #7 leaves the risk screen's deposit-percentage cap blank and tries the trading switch: a refusal naming the cap and the switch stays off; off by default and off again after any version change`, async () => {
  const dev = await developer();
  const name = 'TEST risk caps';
  const modules = rules();
  const key = `${J}:${RUN_ID}:${name}:${Date.now()}`;
  const saved = await dev.answered('studio.save', {
    ...strategyBody(name, modules),
    clientStrategyId: key,
    idempotencyKey: `studio.save:${key}`,
  });
  const strategyId = saved.id;

  // Off by default, on a strategy nobody has touched.
  const fresh = await dev.answered('risk.get', { strategyId }, 'GET');
  expect(fresh.trading).toMatchObject({ on: false, version: null });
  // Every cap but the deposit percentage set; that one left blank.
  const caps = { depositPercent: '', maxPositionNotional: '10', maxDailyLoss: '10', equityFloor: '10' };
  const set = await dev.answered('risk.set', { strategyId, caps, floorPolicy: 'reduce_only' });
  expect(set.unset).toEqual(['depositPercent']);
  const blank = await dev.refused('risk.trading', { strategyId, on: true });
  expect(blank).toContain('quant.risk_cap_unset');
  expect(blank).toContain('still blank: Deposit-percentage cap');
  expect((await dev.answered('risk.get', { strategyId }, 'GET')).trading.on).toBe(false);

  // With the cap set the switch turns on; a new version of the strategy turns it off again.
  await dev.answered('risk.set', { strategyId, caps: { ...caps, depositPercent: '10' }, floorPolicy: 'reduce_only' });
  const on = await dev.answered('risk.trading', { strategyId, on: true });
  expect(on.trading).toMatchObject({ on: true, version: 1 });
  const updated = await dev.answered('studio.update', {
    id: strategyId,
    ...strategyBody(name, rules({ slow: '3' })),
    idempotencyKey: `studio.update:${key}:v2`,
  });
  expect(updated.version).toBe(2);
  const after = await dev.answered('risk.get', { strategyId }, 'GET');
  expect(after.latestVersion).toBe(2);
  expect(after.trading).toMatchObject({ on: false, offByNewVersion: true });
});

test(`${J} #8 lets equity fall below the equity-stop floor: the strategy turns reduce-only and the event is recorded; with the close-out policy a close-out order is placed once`, async () => {
  test.setTimeout(15 * 60_000);
  const dev = await developer();
  const window = await tapeWindow(60);

  // A floor a cent under the 1000 starting cash: the first entry's fee alone takes equity below it.
  async function floored(name, policy) {
    const strategyId = await saveStrategy(dev, name);
    const caps = { depositPercent: '', maxPositionNotional: '', maxDailyLoss: '', equityFloor: '999.99' };
    const set = await dev.answered('risk.set', { strategyId, caps, floorPolicy: policy });
    expect(set.floorPolicy).toBe(policy);
    return backtest(dev, strategyId, window);
  }
  const equityStops = (result) => result.riskEvents.filter((e) => e.kind === 'equity_stop');

  // Reduce-only: the event is recorded once, at the first bar below the floor, and no entry fills after it.
  const reduce = await floored('TEST floor reduce', 'reduce_only');
  expect(equityStops(reduce)).toHaveLength(1);
  const [event] = equityStops(reduce);
  expect(event.mode).toBe('reduce_only');
  expect(Number(event.equity)).toBeLessThan(999.99);
  const at = Date.parse(event.ts);
  expect(reduce.trades.filter((t) => t.side === 'buy' && Date.parse(t.ts) > at)).toHaveLength(0);
  expect(reduce.trades.filter((t) => t.reason === 'close_out')).toHaveLength(0);

  // With the close-out policy: the same event, and exactly one close-out order, however many bars stay below.
  const close = await floored('TEST floor close', 'close_out');
  expect(equityStops(close)).toHaveLength(1);
  expect(equityStops(close)[0].mode).toBe('close_out');
  expect(close.trades.filter((t) => t.reason === 'close_out')).toHaveLength(1);
  expect(Number(close.totals.openQty)).toBe(0);
});
