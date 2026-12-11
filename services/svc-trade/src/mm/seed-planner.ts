import { parseAmount, type Amount } from '@intafaced/ledger-client';

const SCALE = 10n ** 18n;

export interface SeedLevelIntent {
  side: 'buy' | 'sell';
  price: string;
  qty: string;
  level: number;
}

export interface SeedPlanInput {
  midPrice: string | null | undefined;
  halfSpreadBps: number | null | undefined;
  stepBps: number | null | undefined;
  levels: number;
  qtyPerLevel: string;
}

export type SeedPlan = { ok: true; mid: Amount; intents: SeedLevelIntent[] } | { ok: false; reason: string };

const MM_SEED_BPS_UNSET = 'trade.mm_seed_bps_unset' as const;

function formatScaled(v: bigint): string {
  if (v <= 0n) return '0';
  const whole = v / SCALE;
  let frac = (v % SCALE).toString().padStart(18, '0').replace(/0+$/, '');
  return frac.length === 0 ? whole.toString() : `${whole}.${frac}`;
}

function parsePositiveDecimal(s: string): Amount | null {
  const t = s.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  if (!/[1-9]/.test(t)) return null;
  try {
    return parseAmount(t);
  } catch {
    return null;
  }
}

function priceAtBps(mid: Amount, bps: number, side: 'buy' | 'sell'): Amount {
  const signed = side === 'buy' ? -bps : bps;
  const num = mid * BigInt(10_000 + signed);
  return num / 10_000n;
}

export function planSeedQuotes(input: SeedPlanInput): SeedPlan {
  if (input.midPrice == null || String(input.midPrice).trim() === '') {
    return { ok: false, reason: 'missing_mid' };
  }
  const mid = parsePositiveDecimal(String(input.midPrice));
  if (mid == null) {
    return { ok: false, reason: 'invalid_mid' };
  }
  if (input.halfSpreadBps == null || !Number.isInteger(input.halfSpreadBps) || input.stepBps == null || !Number.isInteger(input.stepBps)) {
    return { ok: false, reason: MM_SEED_BPS_UNSET };
  }
  if (input.halfSpreadBps < 0 || input.halfSpreadBps > 5_000) {
    return { ok: false, reason: 'invalid_half_spread_bps' };
  }
  if (input.stepBps < 0 || input.stepBps > 5_000) {
    return { ok: false, reason: 'invalid_step_bps' };
  }
  if (!Number.isInteger(input.levels) || input.levels < 1 || input.levels > 50) {
    return { ok: false, reason: 'invalid_levels' };
  }
  const qty = parsePositiveDecimal(input.qtyPerLevel);
  if (qty == null) {
    return { ok: false, reason: 'invalid_qty' };
  }

  const intents: SeedLevelIntent[] = [];
  const qtyStr = formatScaled(qty);

  for (let i = 0; i < input.levels; i++) {
    const level = i + 1;
    const bps = input.halfSpreadBps + i * input.stepBps;
    const bid = priceAtBps(mid, bps, 'buy');
    const ask = priceAtBps(mid, bps, 'sell');
    if (bid <= 0n || ask <= 0n || ask <= bid) {
      return { ok: false, reason: 'crossed_or_nonpositive' };
    }
    intents.push({ side: 'buy', price: formatScaled(bid), qty: qtyStr, level });
    intents.push({ side: 'sell', price: formatScaled(ask), qty: qtyStr, level });
  }

  return { ok: true, mid, intents };
}
