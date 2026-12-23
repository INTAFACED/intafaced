import { parseAmount } from '../../shared/money';

const AMOUNT = /^(-)?(\d+)(?:\.(\d+))?$/;
const PLACES = 18;
const WHOLE_LIMIT = 10n ** 20n;

type Levels = [string, string][];
type ParsedLevel = { readonly priceKey: bigint; readonly price: string; readonly quantity: string; readonly qtyScaled: bigint };

function isUnsignedDecimal(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = AMOUNT.exec(value.trim());
  if (!m) return false;
  const [, sign, whole = '0', frac = ''] = m;
  if (frac.length > PLACES || BigInt(whole) >= WHOLE_LIMIT) return false;
  return !(sign === '-' && /[1-9]/.test(whole + frac));
}

function parseSide(raw: unknown): ParsedLevel[] | null {
  if (!Array.isArray(raw)) return null;
  const out: ParsedLevel[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const row = raw[i];
    if (!Array.isArray(row) || row.length !== 2) return null;
    const price = row[0];
    const quantity = row[1];
    if (!isUnsignedDecimal(price) || !isUnsignedDecimal(quantity)) return null;
    const priceKey = parseAmount(price);
    if (priceKey <= 0n) return null;
    out.push({ priceKey, price, quantity, qtyScaled: parseAmount(quantity) });
  }
  return out;
}

function isNonNegSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function sortedLevels(side: Map<bigint, [string, string]>, descending: boolean): Levels {
  const entries = Array.from(side.entries());
  entries.sort((a, b) => (a[0] === b[0] ? 0 : (a[0] < b[0] ? -1 : 1) * (descending ? -1 : 1)));
  const out: Levels = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry) out.push(entry[1]);
  }
  return out;
}

export class LinkedDepth {
  private sequence = -1;
  private acceptedAt: number | null = null;
  private healthy = false;
  private bids = new Map<bigint, [string, string]>();
  private asks = new Map<bigint, [string, string]>();
  private cachedBids: Levels | null = null;
  private cachedAsks: Levels | null = null;

  constructor(readonly marketId: string) {}

  receive(wire: unknown, now = Date.now()): 'accepted' | 'invalid' | 'wrong_market' | 'stale' | 'gap' {
    if (wire === null || typeof wire !== 'object' || Array.isArray(wire)) {
      this.healthy = false;
      return 'invalid';
    }
    const raw = wire as Record<string, unknown>;
    const type = raw.type;
    if (type !== 'snapshot' && type !== 'delta') {
      this.healthy = false;
      return 'invalid';
    }
    const marketId = raw.marketId;
    const sequence = raw.sequence;
    if (typeof marketId !== 'string' || !isNonNegSafeInt(sequence)) {
      this.healthy = false;
      return 'invalid';
    }
    let fromSequence: number | undefined;
    if (type === 'delta') {
      if (!isNonNegSafeInt(raw.fromSequence)) {
        this.healthy = false;
        return 'invalid';
      }
      fromSequence = raw.fromSequence;
    }
    const bids = parseSide(raw.bids);
    const asks = parseSide(raw.asks);
    if (bids === null || asks === null) {
      this.healthy = false;
      return 'invalid';
    }
    if (marketId !== this.marketId) return 'wrong_market';
    if (sequence < this.sequence || (type === 'delta' && sequence === this.sequence)) return 'stale';
    if (type === 'delta' && (!this.healthy || fromSequence !== this.sequence)) {
      this.healthy = false;
      return 'gap';
    }
    if (type === 'snapshot') {
      this.bids.clear();
      this.asks.clear();
      this.cachedBids = null;
      this.cachedAsks = null;
    }
    if (bids.length > 0) {
      for (const level of bids) {
        if (level.qtyScaled === 0n) this.bids.delete(level.priceKey);
        else this.bids.set(level.priceKey, [level.price, level.quantity]);
      }
      this.cachedBids = null;
    }
    if (asks.length > 0) {
      for (const level of asks) {
        if (level.qtyScaled === 0n) this.asks.delete(level.priceKey);
        else this.asks.set(level.priceKey, [level.price, level.quantity]);
      }
      this.cachedAsks = null;
    }
    this.sequence = sequence;
    this.acceptedAt = now;
    this.healthy = true;
    return 'accepted';
  }

  invalidate() {
    this.healthy = false;
  }

  read(now = Date.now()): { fresh: boolean; sequence: number; bids: Levels; asks: Levels; acceptedAt: number | null } {
    this.cachedBids ??= sortedLevels(this.bids, true);
    this.cachedAsks ??= sortedLevels(this.asks, false);
    return {
      fresh: this.healthy && this.acceptedAt !== null && now - this.acceptedAt < 15000,
      sequence: this.sequence,
      bids: this.cachedBids,
      asks: this.cachedAsks,
      acceptedAt: this.acceptedAt,
    };
  }
}
