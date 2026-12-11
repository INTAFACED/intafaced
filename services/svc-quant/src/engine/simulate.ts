import type {
  QUANT_BACKTEST_ASSUMPTIONS,
  QUANT_BACKTEST_REJECT_REASONS,
  QuantEquityStopPolicy,
  QuantRiskEvent,
  QuantSignalRules,
} from '@intafaced/contracts';
import { add, div, formatAmount, mul, parseAmount, sub, type Amount } from '@intafaced/ledger-client/money';
import { exponentialAverage, simpleAverage } from './averages.js';
import type { Bar } from './bars.js';

export type RejectReason = (typeof QUANT_BACKTEST_REJECT_REASONS)[number];
export type Assumption = (typeof QUANT_BACKTEST_ASSUMPTIONS)[number];

export interface SimulationInput {
  readonly rules: QuantSignalRules;
  readonly bars: readonly Bar[];
  readonly spanMs: number;
  readonly cash: Amount;
  readonly feeBps: number;
  readonly slippageBps: Amount;
  readonly delayBars: number;
  readonly account?: MarginAccount | null;
  readonly equityStop?: EquityStop | null;
  /**
   * In place of the averages' cross, what the strategy reads at each close (J-algo-dev-02 #8's random-signal control):
   * 1 a cross up, -1 a cross down, 0 none. Asked once at every close, in order, whatever the position.
   */
  readonly signal?: ((i: number, holding: boolean) => 1 | -1 | 0) | null;
  /**
   * A stop loss or take profit the bar reached is sold at the next bar's open instead of at its level inside the bar
   * (J-algo-dev-02 #9). Absent, the level inside the bar.
   */
  readonly exitsAtNextOpen?: boolean;
}

export interface EquityStop {
  readonly floor: Amount;
  readonly policy: QuantEquityStopPolicy;
}

export interface MarginAccount {
  readonly leverage: Amount;
  readonly marginCallPercent: Amount;
  readonly maintenanceRate: Amount;
}

export interface MarginEvent {
  readonly ts: string;
  readonly kind: 'margin_call' | 'venue_close';
  readonly price: string;
  readonly marginLevelPercent: string;
}

export interface SimulatedTrade {
  readonly ts: string;
  readonly side: 'buy' | 'sell';
  readonly reason: 'signal' | 'stop_loss' | 'take_profit' | 'venue_close' | 'close_out';
  readonly qty: string;
  readonly barPrice: string;
  readonly price: string;
  readonly fee: string;
  readonly slippage: string;
}

export interface SimulationResult {
  readonly trades: readonly SimulatedTrade[];
  readonly rejected: readonly { readonly ts: string; readonly side: 'buy' | 'sell'; readonly reason: RejectReason }[];
  readonly assumptions: readonly Assumption[];
  readonly equity: readonly { readonly ts: string; readonly equity: string; readonly marginLevelPercent?: string | null }[];
  readonly marginEvents: readonly MarginEvent[];
  readonly riskEvents: readonly QuantRiskEvent[];
  readonly totals: {
    readonly startCash: string;
    readonly gross: string;
    readonly fees: string;
    readonly slippage: string;
    readonly net: string;
    readonly endEquity: string;
    readonly openQty: string;
  };
}

const BPS = parseAmount('10000');

function bpsOf(amount: Amount, bps: number): Amount {
  return (amount * BigInt(bps) + 9_999n) / 10_000n;
}

function abs(value: Amount): Amount {
  return value < 0n ? -value : value;
}
const HUNDRED = parseAmount('100');
const PERCENT_CUT = parseAmount('0.0001');

interface Pending {
  readonly side: 'buy' | 'sell';
  readonly dueMs: number;
}

export function simulateSignalRules(input: SimulationInput): SimulationResult {
  const { rules, bars } = input;
  const closes = bars.map((bar) => bar.close);
  const average = rules.signal.average === 'ema' ? exponentialAverage : simpleAverage;
  const fast = average(closes, Number(rules.signal.fast));
  const slow = average(closes, Number(rules.signal.slow));
  const slip = div(input.slippageBps, BPS, 'half-up');
  const stopLoss = rules.exit.stopLossPercent ? div(parseAmount(rules.exit.stopLossPercent), HUNDRED, 'half-up') : null;
  const takeProfit = rules.exit.takeProfitPercent ? div(parseAmount(rules.exit.takeProfitPercent), HUNDRED, 'half-up') : null;

  let cash = input.cash;
  let qty = 0n;
  let entry: Amount | null = null;
  let pending: Pending | null = null;
  let grossCash = input.cash;
  let fees = 0n;
  let slippage = 0n;
  const trades: SimulatedTrade[] = [];
  const rejected: { ts: string; side: 'buy' | 'sell'; reason: RejectReason }[] = [];
  const applied = new Set<Assumption>(['long_only', 'averages_over_traded_bars']);
  const equity: { ts: string; equity: string; marginLevelPercent?: string | null }[] = [];
  const account = input.account ?? null;
  const marginEvents: MarginEvent[] = [];
  let used = 0n;
  let called = false;
  if (account) applied.add('margin_level_at_bar_low');
  const equityStop = input.equityStop ?? null;
  const riskEvents: QuantRiskEvent[] = [];
  if (equityStop) applied.add('equity_stop_at_bar_low');
  let reduceOnly = false;

  function levelAt(price: Amount): Amount | null {
    if (!account || qty === 0n || used === 0n) return null;
    const exact = div(mul(add(cash, mul(qty, price, 'half-up')), HUNDRED, 'floor'), used, 'floor');
    return (exact / PERCENT_CUT) * PERCENT_CUT;
  }

  function priceAtLevel(percent: Amount): Amount {
    return div(sub(mul(used, div(percent, HUNDRED, 'floor'), 'ceil'), cash), qty, 'ceil');
  }

  function priceAtMaintenance(rate: Amount): Amount {
    if (cash >= 0n) return 0n;
    return div(-cash, mul(qty, sub(parseAmount('1'), rate), 'floor'), 'floor');
  }

  function marginFor(notional: Amount): Amount {
    return account ? div(notional, account.leverage, 'ceil') : notional;
  }

  function sizeAt(price: Amount): Amount {
    const value = parseAmount(rules.sizing.value);
    if (rules.sizing.kind === 'quantity') return value;
    const budget = rules.sizing.kind === 'cash' ? value : mul(cash, div(value, HUNDRED, 'floor'), 'floor');
    const perUnit = add(marginFor(price), bpsOf(price, input.feeBps));
    const size = div(budget, perUnit, 'floor');
    const cost = (q: Amount) => {
      const notional = mul(q, price, 'half-up');
      return add(marginFor(notional), bpsOf(notional, input.feeBps));
    };
    return cost(size) > budget ? size - 1n : size;
  }

  function fill(i: number, side: 'buy' | 'sell', reason: SimulatedTrade['reason'], barPrice: Amount, slipped: boolean): void {
    const bar = bars[i]!;
    const ts = new Date(bar.openTimeMs).toISOString();
    const move = slipped ? mul(barPrice, slip, 'ceil') : 0n;
    const price = side === 'buy' ? add(barPrice, move) : sub(barPrice, move);
    const size = side === 'buy' ? sizeAt(price) : qty;
    if (size <= 0n) {
      rejected.push({ ts, side, reason: 'no_size' });
      return;
    }
    const notional = mul(size, price, 'half-up');
    const barNotional = mul(size, barPrice, 'half-up');
    const fee = bpsOf(notional, input.feeBps);
    const margin = marginFor(notional);
    if (side === 'buy' && add(margin, fee) > cash) {
      rejected.push({ ts, side, reason: 'insufficient_cash' });
      return;
    }
    if (side === 'buy') {
      cash = sub(cash, add(notional, fee));
      used = margin;
      called = false;
      grossCash = sub(grossCash, barNotional);
      qty = add(qty, size);
      entry = price;
    } else {
      cash = add(cash, sub(notional, fee));
      grossCash = add(grossCash, barNotional);
      qty = 0n;
      entry = null;
      used = 0n;
    }
    fees = add(fees, fee);
    slippage = add(slippage, abs(sub(notional, barNotional)));
    trades.push({
      ts,
      side,
      reason,
      qty: formatAmount(size),
      barPrice: formatAmount(barPrice),
      price: formatAmount(price),
      fee: formatAmount(fee),
      slippage: formatAmount(abs(sub(notional, barNotional))),
    });
  }

  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i]!;
    const atOpen = pending as Pending | null;
    if (atOpen && bar.openTimeMs >= atOpen.dueMs) {
      fill(i, atOpen.side, 'signal', bar.open, true);
      pending = null;
    }
    let stoppedOut = false;
    if (account && qty > 0n) {
      const callAt = priceAtLevel(account.marginCallPercent);
      const stopAt = priceAtMaintenance(account.maintenanceRate);
      const ts = new Date(bar.openTimeMs).toISOString();
      const event = (kind: MarginEvent['kind'], at: Amount) => {
        const price = bar.open <= at ? bar.open : at;
        marginEvents.push({ ts, kind, price: formatAmount(price), marginLevelPercent: formatAmount(levelAt(price) ?? 0n) });
        return price;
      };
      if (!called && bar.low <= callAt) {
        event('margin_call', callAt);
        called = true;
      }
      if (bar.low <= stopAt) {
        if (stopLoss !== null || takeProfit !== null) applied.add('venue_close_before_exits');
        fill(i, 'sell', 'venue_close', event('venue_close', stopAt), true);
        stoppedOut = true;
        if ((pending as Pending | null)?.side === 'sell') pending = null;
        if (cash < 0n) applied.add('loss_beyond_margin');
      }
    }
    if (!stoppedOut && qty > 0n && entry !== null) {
      const stop = stopLoss === null ? null : sub(entry, mul(entry, stopLoss, 'half-up'));
      const target = takeProfit === null ? null : add(entry, mul(entry, takeProfit, 'half-up'));
      const stopHit = stop !== null && bar.low <= stop;
      const targetHit = target !== null && bar.high >= target;
      if ((stopHit || targetHit) && input.exitsAtNextOpen) {
        // Sold at the next bar's open, like a signal read on this close; a sell already queued stands.
        if (pending === null || pending.side !== 'sell') pending = { side: 'sell', dueMs: bar.openTimeMs + input.spanMs };
      } else if (stopHit) {
        if (targetHit) applied.add('stop_loss_first');
        fill(i, 'sell', 'stop_loss', bar.open <= stop ? bar.open : stop, true);
      } else if (targetHit) {
        applied.add('take_profit_without_slippage');
        fill(i, 'sell', 'take_profit', bar.open >= target ? bar.open : target, false);
      }
      // As after the venue's close: the position is closed, so a sell the strategy queued for it is dropped.
      if ((stopHit || targetHit) && !input.exitsAtNextOpen && pending?.side === 'sell') pending = null;
    }
    if (equityStop && !reduceOnly) {
      const atLow = add(cash, mul(qty, bar.low, 'half-up'));
      if (atLow < equityStop.floor) {
        reduceOnly = true;
        riskEvents.push({
          ts: new Date(bar.openTimeMs).toISOString(),
          kind: 'equity_stop',
          mode: equityStop.policy,
          floor: formatAmount(equityStop.floor),
          equity: formatAmount(atLow),
        });
        if ((pending as Pending | null)?.side === 'buy') pending = null;
        if (equityStop.policy === 'close_out' && qty > 0n) {
          const at = div(sub(equityStop.floor, cash), qty, 'ceil');
          fill(i, 'sell', 'close_out', bar.open <= at ? bar.open : at, true);
          if ((pending as Pending | null)?.side === 'sell') pending = null;
        }
      }
    }
    // The strategy, on this close: a cross of the fast average over the slow one, or the signal given in its place.
    const f: Amount | null = fast[i] ?? null;
    const s: Amount | null = slow[i] ?? null;
    const pf: Amount | null = i > 0 ? (fast[i - 1] ?? null) : null;
    const ps: Amount | null = i > 0 ? (slow[i - 1] ?? null) : null;
    // Asked at every close, whatever happens next, so a seeded signal draws the same numbers on every run.
    const given = input.signal ? input.signal(i, qty > 0n) : null;
    const averaged = f === null || s === null || pf === null || ps === null ? null : pf <= ps && f > s ? 1 : pf >= ps && f < s ? -1 : 0;
    const cross = input.signal ? given : averaged;
    if (pending === null && cross !== null) {
      const crossedUp: boolean = cross === 1;
      const crossedDown: boolean = cross === -1;
      const side: 'buy' | 'sell' | null = crossedUp && qty === 0n ? 'buy' : crossedDown && qty > 0n ? 'sell' : null;
      if (side === 'buy' && reduceOnly) {
        rejected.push({ ts: new Date(bar.openTimeMs).toISOString(), side, reason: 'reduce_only' });
      } else if (side) pending = { side, dueMs: bar.openTimeMs + (1 + input.delayBars) * input.spanMs };
    }
    const point = { ts: new Date(bar.openTimeMs).toISOString(), equity: formatAmount(add(cash, mul(qty, bar.close, 'half-up'))) };
    if (account) {
      const level = levelAt(bar.close);
      equity.push({ ...point, marginLevelPercent: level === null ? null : formatAmount(level) });
    } else equity.push(point);
  }
  const unfilled = pending as Pending | null;
  if (unfilled) rejected.push({ ts: new Date(unfilled.dueMs).toISOString(), side: unfilled.side, reason: 'unfilled_at_window_end' });
  if (qty > 0n) applied.add('open_position_marked_at_last_close');

  const last = bars[bars.length - 1];
  const mark = last ? mul(qty, last.close, 'half-up') : 0n;
  const endEquity = add(cash, mark);
  return {
    trades,
    rejected,
    equity,
    marginEvents,
    riskEvents,
    assumptions: [...applied],
    totals: {
      startCash: formatAmount(input.cash),
      gross: formatAmount(sub(add(grossCash, mark), input.cash)),
      fees: formatAmount(fees),
      slippage: formatAmount(slippage),
      net: formatAmount(sub(endEquity, input.cash)),
      endEquity: formatAmount(endEquity),
      openQty: formatAmount(qty),
    },
  };
}
