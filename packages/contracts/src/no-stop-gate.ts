/**
 * Shared exact-decimal rule (`no_stop_prod_wd_liq`) deciding when an open trade with no stop
 * should speak proactively on Home, on the desk, and via closed-app notices.
 *
 * Stays quiet ONLY when the coin's worst 24-hour adverse move over the past year (or the explicit 10% fallback
 * when daily history cannot be read) is known to end before the trade's liquidation price. Where that price is not
 * known, nobody may take the trade for one that survives: it speaks, and claims no price.
 *
 * Pure scaled-bigint arithmetic (zero floating-point numbers, zero runtime dependencies) so customer
 * screens and backend services evaluate the exact same boundary.
 */

const SCALE_DIGITS = 18;
const SCALE = 10n ** BigInt(SCALE_DIGITS);
const DEC_RE = /^([+-])?(\d+)(?:\.(\d+))?$/;

/** Explicit 10% adverse move share used when fewer than 7 days of daily history can be read. */
export const NO_STOP_FALLBACK_MOVE = '0.1';
const FALLBACK_MOVE_SCALED = 10n ** BigInt(SCALE_DIGITS - 1); // 0.1 * 10^18

/** How far from liquidation a trade is called near: under 10%, and told again under 5% and under 2%. */
export const NEAR_LIQUIDATION = ['0.1', '0.05', '0.02'] as const;
/** Only from so far away does it begin anew, so a price that hovers at a step tells it once. */
export const NEAR_LIQUIDATION_AGAIN = '0.15';

export interface NoStopGateInput {
  readonly side: 'long' | 'short';
  /** Current mark price as an exact decimal string, or null when unread. */
  readonly mark: string | null;
  /** Liquidation price as an exact decimal string. `none`: no price closes it. Null: it is not known. */
  readonly liquidation: string | 'none' | null;
  /** Pre-computed fractional distance from mark to liquidation (e.g. "0.182" = 18.2%), used only when mark or liquidation is absent. */
  readonly room?: string | null;
  /** Coin's past-year worst 24-hour adverse move share (e.g. "0.2107" = 21.07%), or null when daily history is unread. */
  readonly worstDayMove: string | null;
}

/** Parse a decimal string into a scaled 18-decimal bigint (ceiling-safe exact for <=18 fractional digits; truncates beyond 18). */
function parseScaled(raw: string | null | undefined): bigint | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = DEC_RE.exec(trimmed);
  if (!match) return null;
  const neg = match[1] === '-';
  const whole = BigInt(match[2] ?? '0');
  const fracRaw = match[3] ?? '';
  const fracPadded = (fracRaw + '0'.repeat(SCALE_DIGITS)).slice(0, SCALE_DIGITS);
  const scaled = whole * SCALE + BigInt(fracPadded);
  return neg ? -scaled : scaled;
}

/** `closes`: that day would close the trade by force. `survives`: it wouldn't. `unknown`: nobody can tell, which is never `survives`. */
export type WorstDayEnds = 'closes' | 'survives' | 'unknown';

/**
 * `closes` iff a move equal to the coin's worst 24-hour adverse day this year (or the explicit 10% fallback
 * when daily history is unread) reaches or crosses the trade's forced-close (liquidation) price.
 *
 * Exact cross-multiplication (`move * mark >= adverseDiff * SCALE`) avoids any division rounding drift
 * between client (`apps/customer`) and server (`services/svc-trade`).
 */
export function worstDayEnds(input: NoStopGateInput): WorstDayEnds {
  if (input.liquidation === 'none') return 'survives';
  const parsedMove = parseScaled(input.worstDayMove);
  const move = parsedMove !== null && parsedMove > 0n ? parsedMove : FALLBACK_MOVE_SCALED;

  const mark = parseScaled(input.mark);
  const liq = parseScaled(input.liquidation);
  if (mark !== null && mark > 0n && liq !== null && liq > 0n) {
    const diff = input.side === 'long' ? mark - liq : liq - mark;
    return diff <= 0n || move * mark >= diff * SCALE ? 'closes' : 'survives';
  }

  const room = parseScaled(input.room);
  if (room !== null && room >= 0n) {
    return move >= room ? 'closes' : 'survives';
  }

  return 'unknown';
}
