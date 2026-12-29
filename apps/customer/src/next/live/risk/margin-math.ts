/** Pure BigInt margin & single-market liquidation math shared by safe-money and draft-impact. */
export type Dec = string;

export interface MarginTier {
  readonly lowerBound?: Dec;
  readonly maintenanceRate: Dec;
  readonly maintenanceDeduction: Dec;
}

export type LiqState = { readonly is: 'price'; readonly price: Dec } | { readonly is: 'none' } | { readonly is: 'unknown' };

export interface ParsedTier {
  readonly rate: bigint;
  readonly deduction: bigint;
}

export interface LiqCalc {
  readonly state: LiqState;
  readonly price: bigint | null;
  readonly liquidatedNow: boolean;
  readonly room: bigint | null;
}

export const SCALE = 10n ** 18n;

export function parseDec(raw: Dec | null | undefined): bigint | null {
  if (raw === null || raw === undefined || typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  const neg = s.startsWith('-');
  const u = neg ? s.slice(1) : s.startsWith('+') ? s.slice(1) : s;
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(u)) return null;
  const dot = u.indexOf('.');
  const whole = dot === -1 ? u : u.slice(0, dot) || '0';
  const frac = dot === -1 ? '' : u.slice(dot + 1);
  if (frac.length > 18) {
    const scaled = BigInt(whole) * SCALE + BigInt(frac.slice(0, 18));
    return neg && scaled !== 0n ? -scaled : scaled;
  }
  const scaled = BigInt(whole) * SCALE + BigInt(frac.padEnd(18, '0'));
  return neg && scaled !== 0n ? -scaled : scaled;
}

export function formatDec(v: bigint): Dec {
  if (v === 0n) return '0';
  const neg = v < 0n;
  const a = neg ? -v : v;
  const w = a / SCALE;
  const r = a % SCALE;
  if (r === 0n) return `${neg ? '-' : ''}${w}`;
  const f = r.toString().padStart(18, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${w}.${f}`;
}

export function divCeil(a: bigint, b: bigint): bigint {
  if (a >= 0n) return (a + b - 1n) / b;
  return a / b;
}

export function divFloor(a: bigint, b: bigint): bigint {
  if (a >= 0n) return a / b;
  return -((-a + b - 1n) / b);
}

export function mulCeil(a: bigint, b: bigint): bigint {
  return divCeil(a * b, SCALE);
}

export function mulFloor(a: bigint, b: bigint): bigint {
  return divFloor(a * b, SCALE);
}

export function divScaledFloor(a: bigint, b: bigint): bigint {
  return divFloor(a * SCALE, b);
}

export function absBig(v: bigint): bigint {
  return v < 0n ? -v : v;
}

export function maxBig(a: bigint, b: bigint): bigint {
  return a > b ? a : b;
}

export function minBig(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

export function mmOf(tiers: readonly MarginTier[] | readonly ParsedTier[], notional: bigint): bigint {
  if (notional <= 0n || tiers.length === 0) return 0n;
  let best = 0n;
  for (let i = 0; i < tiers.length; i += 1) {
    const t = tiers[i]!;
    const rate = 'rate' in t ? t.rate : (parseDec(t.maintenanceRate) ?? 0n);
    const ded = 'deduction' in t ? t.deduction : (parseDec(t.maintenanceDeduction) ?? 0n);
    const val = mulCeil(notional, rate) - ded;
    if (val > best) best = val;
  }
  return best;
}

export function mmOfParsed(tiers: readonly ParsedTier[], notional: bigint): bigint {
  if (notional <= 0n || tiers.length === 0) return 0n;
  let best = 0n;
  for (let i = 0; i < tiers.length; i += 1) {
    const t = tiers[i]!;
    const val = mulCeil(notional, t.rate) - t.deduction;
    if (val > best) best = val;
  }
  return best;
}

export function singleMarketLiqPrice(
  tiers: readonly MarginTier[],
  signedSize: bigint,
  mark: bigint,
  step: bigint,
  poolEquity: bigint | null,
  totalPoolMM: bigint,
): LiqState {
  const parsed: ParsedTier[] = [];
  for (const t of tiers) {
    const r = parseDec(t.maintenanceRate);
    const d = parseDec(t.maintenanceDeduction);
    if (r === null || d === null) return { is: 'unknown' };
    parsed.push({ rate: r, deduction: d });
  }
  return calcLiq(parsed, signedSize, mark, step, poolEquity, totalPoolMM).state;
}

export function calcLiq(
  tiers: readonly ParsedTier[] | null,
  signedSize: bigint,
  mark: bigint | null,
  step: bigint | null,
  poolEquity: bigint | null,
  totalPoolMM: bigint,
): LiqCalc {
  if (
    poolEquity === null ||
    !tiers ||
    tiers.length === 0 ||
    mark === null ||
    mark <= 0n ||
    signedSize === 0n ||
    step === null ||
    step <= 0n
  ) {
    return { state: { is: 'unknown' }, price: null, liquidatedNow: false, room: null };
  }
  const spare = poolEquity - totalPoolMM;
  if (spare <= 0n) {
    return {
      state: { is: 'price', price: formatDec(mark) },
      price: mark,
      liquidatedNow: true,
      room: 0n,
    };
  }
  const long = signedSize > 0n;
  const q = long ? signedSize : -signedSize;
  const mmSelf = mmOfParsed(tiers, mulCeil(q, mark));
  const avail = spare + mmSelf;

  let raw: bigint | null = null;
  if (long) {
    for (let i = 0; i < tiers.length; i += 1) {
      const t = tiers[i]!;
      const den = q * (SCALE - t.rate);
      if (den <= 0n) return { state: { is: 'unknown' }, price: null, liquidatedNow: false, room: null };
      const num = q * mark * SCALE - (avail + t.deduction) * SCALE * SCALE;
      const cand = divCeil(num, den);
      if (raw === null || cand > raw) raw = cand;
    }
    if (raw === null || raw <= 0n) {
      return { state: { is: 'none' }, price: null, liquidatedNow: false, room: null };
    }
    const tickPx = divCeil(raw, step) * step;
    const room = tickPx >= mark ? 0n : divScaledFloor(mark - tickPx, mark);
    return {
      state: { is: 'price', price: formatDec(tickPx) },
      price: tickPx,
      liquidatedNow: false,
      room,
    };
  } else {
    for (let i = 0; i < tiers.length; i += 1) {
      const t = tiers[i]!;
      const den = q * (SCALE + t.rate);
      const num = q * mark * SCALE + (avail + t.deduction) * SCALE * SCALE;
      const cand = divFloor(num, den);
      if (raw === null || cand < raw) raw = cand;
    }
    if (raw === null || raw <= 0n) {
      return {
        state: { is: 'price', price: formatDec(mark) },
        price: mark,
        liquidatedNow: true,
        room: 0n,
      };
    }
    const tickPx = divFloor(raw, step) * step;
    if (tickPx <= 0n) {
      return {
        state: { is: 'price', price: formatDec(mark) },
        price: mark,
        liquidatedNow: true,
        room: 0n,
      };
    }
    const room = tickPx <= mark ? 0n : divScaledFloor(tickPx - mark, mark);
    return {
      state: { is: 'price', price: formatDec(tickPx) },
      price: tickPx,
      liquidatedNow: false,
      room,
    };
  }
}
