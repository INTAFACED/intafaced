import { abs, add, div, formatAmount, max, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { liquidationPriceOf, maintenanceMarginOf, type DeductedMarginTier } from '@intafaced/venue-contracts';
import { amt, arr, int, obj, type Json } from './wire-json.js';

/**
 * What an account is worth after its prices moved, from the exchange's own last answer. Only prices may have changed since: what is held, the cash
 * and the margin modes are taken as they stand in that answer.
 *
 * Each figure is first worked out at the prices of the answer itself. Where one comes out different from what the exchange said, we don't
 * know its sum well enough, so there is no answer, and the exchange is asked again.
 */

type Fields = { readonly [key: string]: Json };
interface Held {
  readonly row: Fields;
  readonly size: Amount;
  /** What it is worth in the answer, and at the marks of now: below zero for a short. */
  readonly before: Amount;
  readonly after: Amount;
  /** What was paid for it, below zero for a short. */
  readonly cost: Amount;
  readonly leverage: Amount;
  /** The cash that stands behind this one alone, or null where the whole account does. */
  readonly ownCash: Amount | null;
  readonly tiers: readonly DeductedMarginTier[];
}
interface Worth {
  readonly row: Fields;
  readonly value: Amount;
  readonly pnl: Amount;
  readonly roe: Amount;
  readonly margin: Amount;
  /** Null: no price closes it. */
  readonly forcedAt: Amount | null;
}
interface Totals {
  readonly all: { readonly account: Amount; readonly open: Amount; readonly margin: Amount };
  readonly shared: { readonly account: Amount; readonly open: Amount; readonly margin: Amount };
  readonly maintenance: Amount;
}

const TEN = parseAmount('10');
/** External: a figure in dollars has six decimals, and a sum of them may be off by one of the last for each. */
const DOLLAR_STEP = parseAmount('0.000001');
const OFF = parseAmount('0.00001');
/** External: the exchange's own liquidation prices agree with its formula to about seven digits. */
const OFF_SHARE = parseAmount('0.000002');

export interface Repricing {
  /** The mark of a market now, or undefined where nobody says it. */
  readonly markOf: (coin: string) => string | undefined;
  readonly tiersOf: (coin: string) => readonly DeductedMarginTier[] | null;
  /** The orders that wait, as the exchange lists them. */
  readonly orders: readonly Fields[];
}

/** Null: it can't be told, and only the exchange knows. */
export function atMarks(state: Fields, { markOf, tiersOf, orders }: Repricing): { [key: string]: Json } | null {
  const held: Held[] = [];
  for (const one of arr(state.assetPositions, 'assetPositions')) {
    const row = obj(obj(one, 'assetPosition').position, 'position');
    const coin = String(row.coin);
    const [tiers, mark, size] = [tiersOf(coin), markOf(coin), amt(row.szi, 'szi')];
    if (tiers === null || tiers.length === 0 || mark === undefined || size === ZERO) return null;
    const leverage = obj(row.leverage, 'position leverage');
    const value = size > ZERO ? amt(row.positionValue, 'positionValue') : -amt(row.positionValue, 'positionValue');
    held.push({
      row,
      size,
      before: value,
      after: mul(size, amt(mark, 'mark'), 'floor'),
      cost: sub(value, amt(row.unrealizedPnl, 'unrealizedPnl')),
      leverage: parseAmount(String(int(leverage.value, 'leverage value'))),
      ownCash: leverage.type === 'isolated' ? amt(leverage.rawUsd, 'rawUsd') : null,
      tiers,
    });
  }
  const cash = {
    all: amt(obj(state.marginSummary, 'marginSummary').totalRawUsd, 'totalRawUsd'),
    shared: amt(obj(state.crossMarginSummary, 'crossMarginSummary').totalRawUsd, 'cross totalRawUsd'),
  };
  const [before, after] = [worked(held, 'before', cash), worked(held, 'after', cash)];
  if (!before.each.every((one) => saysThe(one.row, one)) || !saysTheTotals(state, before.totals)) return null;
  const withdrawable = leaves({ state, rows: held.map(({ row }) => row), orders }, before.totals, after.totals);
  if (withdrawable === null) return null;
  const summary = (said: Json | undefined, { account, open, margin }: Totals['all']) => ({
    ...obj(said, 'margin summary'),
    accountValue: dollars(account),
    totalNtlPos: dollars(open),
    totalMarginUsed: dollars(margin),
  });
  return {
    ...state,
    marginSummary: summary(state.marginSummary, after.totals.all),
    crossMarginSummary: summary(state.crossMarginSummary, after.totals.shared),
    crossMaintenanceMarginUsed: dollars(after.totals.maintenance),
    withdrawable: dollars(withdrawable),
    assetPositions: after.each.map(({ row, value, pnl, roe, margin, forcedAt }) => ({
      type: 'oneWay',
      position: {
        ...row,
        positionValue: dollars(abs(value)),
        unrealizedPnl: dollars(pnl),
        returnOnEquity: formatAmount(roe),
        marginUsed: dollars(margin),
        liquidationPx: forcedAt === null ? null : formatAmount(forcedAt),
      },
    })),
  };
}

function worked(
  held: readonly Held[],
  when: 'before' | 'after',
  cash: { readonly all: Amount; readonly shared: Amount },
): { readonly each: readonly Worth[]; readonly totals: Totals } {
  const sum = (of: readonly Amount[]) => of.reduce(add, ZERO);
  const open = held.map((one) => {
    const value = one[when];
    const keeps = maintenanceMarginOf(one.tiers, abs(value));
    return { ...one, value, keeps, margin: one.ownCash === null ? div(abs(value), one.leverage, 'floor') : add(one.ownCash, value) };
  });
  const shared = open.filter(({ ownCash }) => ownCash === null);
  const [sharedValue, sharedKeeps] = [sum(shared.map(({ value }) => value)), sum(shared.map(({ keeps }) => keeps))];
  const each = open.map(({ row, size, cost, leverage, ownCash, tiers, value, keeps, margin }): Worth => {
    const pnl = sub(value, cost);
    const behind = ownCash ?? sub(add(cash.shared, sub(sharedValue, value)), sub(sharedKeeps, keeps));
    const forcedAt = liquidationPriceOf({ tiers, size, cash: behind, step: 1n });
    const roe = cost === ZERO ? ZERO : div(mul(pnl, leverage, 'floor'), abs(cost), 'floor');
    return { row, value, pnl, roe, margin, forcedAt: forcedAt === ZERO ? null : forcedAt };
  });
  const totals = (of: typeof open, raw: Amount) => ({
    account: add(raw, sum(of.map(({ value }) => value))),
    open: sum(of.map(({ value }) => abs(value))),
    margin: sum(of.map(({ margin }) => margin)),
  });
  return { each, totals: { all: totals(open, cash.all), shared: totals(shared, cash.shared), maintenance: sharedKeeps } };
}

const isNear = (said: Json | undefined, ours: Amount): boolean => typeof said === 'string' && abs(sub(amt(said, 'a figure'), ours)) <= OFF;

function saysThe(row: Fields, { value, pnl, roe, margin, forcedAt }: Worth): boolean {
  const { positionValue, unrealizedPnl, returnOnEquity, marginUsed, liquidationPx } = row;
  const isForcedThere =
    forcedAt === null || typeof liquidationPx !== 'string'
      ? forcedAt === null && liquidationPx === null
      : abs(sub(amt(liquidationPx, 'liquidationPx'), forcedAt)) <= mul(forcedAt, OFF_SHARE, 'ceil');
  return (
    isNear(positionValue, abs(value)) &&
    isNear(unrealizedPnl, pnl) &&
    isNear(returnOnEquity, roe) &&
    isNear(marginUsed, margin) &&
    isForcedThere
  );
}

function saysTheTotals(state: Fields, totals: Totals): boolean {
  const says = (said: Json | undefined, { account, open, margin }: Totals['all']) => {
    const { accountValue, totalNtlPos, totalMarginUsed } = obj(said, 'margin summary');
    return isNear(accountValue, account) && isNear(totalNtlPos, open) && isNear(totalMarginUsed, margin);
  };
  return (
    says(state.marginSummary, totals.all) &&
    says(state.crossMarginSummary, totals.shared) &&
    isNear(state.crossMaintenanceMarginUsed, totals.maintenance)
  );
}

/**
 * What may be taken out. External: the shared money without the larger of its margin and a tenth of what is open, and without what waiting orders
 * hold. Those hold the same as long as none of them stands against something that is open: then it is their own price that counts.
 */
function leaves(
  { state, rows, orders }: { readonly state: Fields; readonly rows: readonly Fields[]; readonly orders: readonly Fields[] },
  before: Totals,
  after: Totals,
): Amount | null {
  const free = ({ shared: { account, margin, open } }: Totals) => sub(account, max(margin, div(open, TEN, 'ceil')));
  const said = amt(state.withdrawable, 'withdrawable');
  const holds = sub(free(before), said);
  // Nothing left says only that it is not enough, and not by how much.
  if (said === ZERO) return free(after) <= max(ZERO, free(before)) ? ZERO : null;
  if (abs(holds) <= OFF) return max(ZERO, free(after));
  const stands = orders.some(({ coin, side, reduceOnly, isTrigger }) =>
    rows.some((row) => row.coin === coin && !reduceOnly && !isTrigger && (side === 'A') === amt(row.szi, 'szi') > ZERO),
  );
  return holds < ZERO || stands ? null : max(ZERO, sub(free(after), holds));
}

/** Cut after six decimals, toward zero. */
const dollars = (value: Amount): string => formatAmount((value / DOLLAR_STEP) * DOLLAR_STEP);
