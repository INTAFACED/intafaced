import { abs, add, formatAmount, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  AddressReader,
  type RealCoin,
  type RealFill,
  type RealFunding,
  type RealList,
  type RealMarginMove,
  type RealMoney,
  type RealMove,
} from '@intafaced/address-reader';
import { HOUR_MS } from '../account.js';
import { MINUTE_MS, roundToCent } from './types.js';

/** Hyperliquid lists withdrawals several minutes after they leave the account; skip windows right beside a listed withdrawal. */
export const WITHDRAWAL_UNCERTAIN_MS = 15 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const STEADY_TOLERANCE = parseAmount('0.01');
const DOLLAR = 0;

export function dexOfCoin(coin: string): string {
  const idx = coin.indexOf(':');
  return idx === -1 ? '' : coin.slice(0, idx);
}

function utcMoment(ms: number): string {
  const d = new Date(ms);
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCDate()} ${mon} ${d.getUTCFullYear()}, ${hh}:${mm} UTC`;
}

export function formatDollarShort(amount: Amount): string {
  const text = formatAmount(roundToCent(abs(amount)));
  const [whole = '0', frac = ''] = text.split('.');
  const withCommas = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const cents = `${frac}00`.slice(0, 2);
  return `${withCommas}.${cents}`;
}

export type BookedNowOutcome =
  | { readonly ok: true; readonly bookedNow: Amount; readonly equityNow: Amount }
  | { readonly ok: false; readonly reason: string };

/**
 * Current booked (realised, open-profit-excluded) margin-backing USDC at the snapshot moment:
 * - `by list`: perps-only clearinghouse `accountValue - openProfit` for one USDC dex.
 * - `together`: shared spot USDC (`token === 0`) minus open profit across all USDC perp dexes (excludes vaults, staking, other coins).
 * - `with loans`: refused because non-USDC collateral haircuts and borrow interest cannot be rebuilt honestly from public history.
 */
export function bookedNowOf(args: {
  readonly money: RealMoney;
  readonly lists: readonly RealList[];
  readonly spot: readonly RealCoin[];
  readonly dex?: string;
}): BookedNowOutcome {
  const { money, lists, spot, dex } = args;
  if (money === 'with loans') {
    return {
      ok: false,
      reason: 'portfolio margin borrows against spot coins and accrues live lending interest that public history does not itemise',
    };
  }
  if (money === 'by list') {
    const targetDex = dex ?? '';
    const list = lists.find((l) => l.list === targetDex);
    if (!list || list.token !== DOLLAR) {
      return { ok: false, reason: `margin pool for ${targetDex || 'main'} is not settled in USDC` };
    }
    const openProfit = list.positions.reduce((sum, p) => add(sum, p.profit), ZERO);
    return { ok: true, bookedNow: sub(list.worth, openProfit), equityNow: list.worth };
  }
  const spotUsdc = spot.filter((c) => c.token === DOLLAR).reduce((sum, c) => add(sum, c.total), ZERO);
  const openProfit = lists
    .filter((l) => l.token === DOLLAR)
    .flatMap((l) => l.positions)
    .reduce((sum, p) => add(sum, p.profit), ZERO);
  return { ok: true, bookedNow: sub(spotUsdc, openProfit), equityNow: spotUsdc };
}

/** Whether two HTTP snapshots of a unified account agree on open USDC positions and booked cash within one cent. */
export function snapshotsAgree(
  a: { readonly lists: readonly RealList[]; readonly spot: readonly RealCoin[] },
  b: { readonly lists: readonly RealList[]; readonly spot: readonly RealCoin[] },
): boolean {
  const ba = bookedNowOf({ money: 'together', lists: a.lists, spot: a.spot });
  const bb = bookedNowOf({ money: 'together', lists: b.lists, spot: b.spot });
  if (!ba.ok || !bb.ok) return false;
  if (abs(sub(ba.bookedNow, bb.bookedNow)) >= STEADY_TOLERANCE) return false;
  const shape = (lists: readonly RealList[]): string =>
    JSON.stringify(
      lists
        .filter((l) => l.token === DOLLAR)
        .flatMap((l) => l.positions)
        .map((p) => [p.coin, String(p.size), p.isolated, p.leverage])
        .sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
    );
  return shape(a.lists) === shape(b.lists);
}

/** Fallback conversion when a caller supplies legacy `RealMove` rows without `marginMoves`. */
export function marginMovesFromRealMoves(moves: readonly RealMove[]): readonly RealMarginMove[] {
  return moves.map((m): RealMarginMove => {
    if (m.what === 'deposit' || m.what === 'sub_account') {
      return { id: m.id, atMs: m.atMs, kind: m.what, perpDelta: m.amount, unifiedDelta: m.amount };
    }
    if (m.what === 'withdrawal') {
      const delta = sub(m.amount, m.fee);
      return { id: m.id, atMs: m.atMs, kind: 'withdraw', perpDelta: delta, unifiedDelta: delta };
    }
    if (m.what === 'vault') {
      const delta = sub(m.amount, m.fee);
      return { id: m.id, atMs: m.atMs, kind: 'vault', perpDelta: delta, unifiedDelta: delta };
    }
    if (m.what === 'staking') {
      if (m.coin === 'USDC') return { id: m.id, atMs: m.atMs, kind: 'cStakingTransfer', perpDelta: null, unifiedDelta: null };
      return { id: m.id, atMs: m.atMs, kind: 'cStakingTransfer', perpDelta: ZERO, unifiedDelta: ZERO };
    }
    const feeUsdc = m.feeCoin === 'USDC' ? m.fee : ZERO;
    const delta = m.coin === 'USDC' ? sub(m.amount, feeUsdc) : -feeUsdc;
    return { id: m.id, atMs: m.atMs, kind: 'transfer', perpDelta: delta, unifiedDelta: delta };
  });
}

export interface MarginRebuildResult {
  readonly ok: true;
  readonly bookedAtT0: Amount;
  readonly equityAtT0: Amount;
  readonly bookedNow: Amount;
  readonly equityNow: Amount;
  readonly fillsCash: Amount;
  readonly fundingCash: Amount;
  readonly movesCash: Amount;
  readonly dex: string | null;
}

export type MarginRebuildOutcome = MarginRebuildResult | { readonly ok: false; readonly reason: string };

/**
 * Rebuilds the exact margin-backing USDC at `startMs` by unwinding every fill, funding settlement, deposit, withdrawal,
 * vault movement, and transfer between `startMs` and `snapAtMs`. Refuses honestly whenever any term is missing or ambiguous.
 */
export function rebuildMarginAtT0(args: {
  readonly money: RealMoney;
  readonly lists: readonly RealList[];
  readonly spot: readonly RealCoin[];
  readonly snapAtMs: number;
  readonly startMs: number;
  readonly heldCoins: readonly string[];
  readonly unrealisedAtT0: Amount;
  readonly rawFills: readonly RealFill[];
  readonly funding: readonly RealFunding[] | null;
  readonly moves: readonly RealMarginMove[] | null;
  readonly spotPairs: ReadonlyMap<string, { readonly token: number; readonly paidIn: number }> | null;
  readonly isPerpCoin: (coin: string) => boolean;
}): MarginRebuildOutcome {
  const { money, lists, spot, snapAtMs, startMs, heldCoins, unrealisedAtT0, rawFills, funding, moves, spotPairs, isPerpCoin } = args;
  if (money === 'with loans') {
    return {
      ok: false,
      reason: 'portfolio margin borrows against spot coins and accrues live lending interest that public history does not itemise',
    };
  }

  const dexTokens = new Map<string, number>(lists.map((l) => [l.list, l.token]));
  let targetDex: string | null = null;
  if (money === 'by list') {
    const heldDexes = [...new Set(heldCoins.map(dexOfCoin))];
    if (heldDexes.length === 0) return { ok: false, reason: 'no open positions at the start of the window' };
    if (heldDexes.length > 1) {
      return { ok: false, reason: `positions at ${utcMoment(startMs)} sat in separate perp margin pools` };
    }
    targetDex = heldDexes[0] ?? '';
    if (dexTokens.get(targetDex) !== DOLLAR) {
      return { ok: false, reason: `margin pool for ${targetDex || 'main'} is not settled in USDC` };
    }
  } else {
    for (const coin of heldCoins) {
      if (dexTokens.get(dexOfCoin(coin)) !== DOLLAR) {
        return { ok: false, reason: `position ${coin} at ${utcMoment(startMs)} does not settle in USDC` };
      }
    }
  }

  const nowBooked = bookedNowOf({ money, lists, spot, ...(targetDex !== null ? { dex: targetDex } : {}) });
  if (!nowBooked.ok) return nowBooked;

  if (funding === null) {
    return { ok: false, reason: `funding history after ${utcMoment(startMs)} is incomplete` };
  }
  let fundingCash = ZERO;
  for (const u of funding) {
    const dex = dexOfCoin(u.coin);
    if (money === 'by list') {
      if (dex !== targetDex) continue;
    } else {
      const tok = dexTokens.get(dex);
      if (tok === undefined) return { ok: false, reason: `funding on ${u.coin} has an unknown collateral token` };
      if (tok !== DOLLAR) continue;
    }
    if (u.samples !== undefined && u.samples >= 2) {
      const dayEnd = u.atMs + DAY_MS;
      if (u.atMs <= startMs && startMs < dayEnd) {
        return { ok: false, reason: `funding for ${u.coin} on ${utcMoment(startMs)} is grouped into a full-day total` };
      }
      if (u.atMs > startMs && u.atMs <= snapAtMs) {
        if (dayEnd > snapAtMs) {
          return { ok: false, reason: `funding for ${u.coin} at ${utcMoment(u.atMs)} is grouped past the snapshot` };
        }
        fundingCash = add(fundingCash, u.amount);
      }
      continue;
    }
    if (u.atMs > startMs && u.atMs <= snapAtMs) {
      fundingCash = add(fundingCash, u.amount);
    }
  }

  if (moves === null) {
    return { ok: false, reason: `deposit and transfer history after ${utcMoment(startMs)} is incomplete` };
  }
  let movesCash = ZERO;
  for (const m of moves) {
    if (m.leftAtMs !== undefined && m.leftAtMs <= startMs && m.atMs >= startMs) {
      return { ok: false, reason: `a withdrawal around ${utcMoment(startMs)} makes starting trading margin uncertain` };
    }
    if (m.kind === 'withdraw' && m.atMs >= startMs && m.atMs <= startMs + WITHDRAWAL_UNCERTAIN_MS) {
      return { ok: false, reason: `a withdrawal listed near ${utcMoment(startMs)} makes starting trading margin uncertain` };
    }
    if (m.kind === 'withdraw' && m.leftAtMs !== undefined && m.leftAtMs <= snapAtMs && m.atMs > snapAtMs) {
      return { ok: false, reason: `a withdrawal was in flight at the snapshot moment` };
    }
    if (m.atMs < startMs || m.atMs > snapAtMs) continue;
    if (money === 'together') {
      if (m.unifiedDelta === null) {
        return { ok: false, reason: `ledger update (${m.kind}) at ${utcMoment(m.atMs)} cannot be counted into margin` };
      }
      movesCash = add(movesCash, m.unifiedDelta);
    } else {
      if (m.perpDelta === null) {
        return { ok: false, reason: `ledger update (${m.kind}) at ${utcMoment(m.atMs)} cannot be counted into margin` };
      }
      if (targetDex === '') {
        movesCash = add(movesCash, m.perpDelta);
      } else if (m.kind === 'send') {
        movesCash = add(movesCash, m.dexDeltas?.[targetDex ?? ''] ?? ZERO);
      }
    }
  }

  let fillsCash = ZERO;
  for (const f of rawFills) {
    if (f.atMs < startMs || f.atMs > snapAtMs) continue;
    if (!isPerpCoin(f.coin)) {
      if (money === 'by list') continue;
      let paidInDollar = AddressReader.isPrediction(f.coin);
      if (!paidInDollar) {
        const pair = spotPairs?.get(f.coin);
        if (!pair) return { ok: false, reason: `spot trade on ${f.coin} has an unknown quote asset` };
        paidInDollar = pair.paidIn === DOLLAR;
      }
      const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;
      if (!paidInDollar) {
        fillsCash = sub(fillsCash, feeUsdc);
        continue;
      }
      const notional = mul(f.size, f.price);
      const gross = f.side === 'buy' ? -notional : notional;
      fillsCash = add(fillsCash, sub(gross, feeUsdc));
      continue;
    }
    const dex = dexOfCoin(f.coin);
    if (money === 'by list') {
      if (dex !== targetDex) continue;
      const realised = f.made ?? ZERO;
      const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;
      fillsCash = add(fillsCash, sub(realised, feeUsdc));
    } else {
      const tok = dexTokens.get(dex);
      if (tok === undefined) return { ok: false, reason: `fill on ${f.coin} has an unknown collateral token` };
      const realised = tok === DOLLAR ? (f.made ?? ZERO) : ZERO;
      const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;
      fillsCash = add(fillsCash, sub(realised, feeUsdc));
    }
  }

  const deltaAfterT0 = add(add(fillsCash, fundingCash), movesCash);
  const bookedAtT0 = sub(nowBooked.bookedNow, deltaAfterT0);
  const equityAtT0 = add(bookedAtT0, unrealisedAtT0);
  return {
    ok: true,
    bookedAtT0,
    equityAtT0,
    bookedNow: nowBooked.bookedNow,
    equityNow: nowBooked.equityNow,
    fillsCash,
    fundingCash,
    movesCash,
    dex: targetDex,
  };
}
