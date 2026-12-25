// Exact decimal-string <-> scaled BigInt (1e-18) helpers for stranger verification.
// Money is never converted to JS `number`.

const SCALE = 18n;
const UNIT = 10n ** SCALE;

/** Parse a signed or unsigned decimal string (optionally prefixed with `$` and commas) into 1e-18 bigint units, or null. */
export function parseMoneyUnits(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .replace(/−/g, '-')
    .replace(/^\$\s*/, '')
    .replace(/^([+-])\s*\$\s*/, '$1')
    .replace(/,/g, '');
  const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) return null;
  const sign = match[1] === '-' ? -1n : 1n;
  const whole = BigInt(match[2]);
  const fracRaw = match[3] ?? '';
  if (fracRaw.length > 18) return null;
  const frac = BigInt(fracRaw.padEnd(18, '0'));
  return sign * (whole * UNIT + frac);
}

/** Format scaled 1e-18 bigint units back to a canonical decimal string (trimming trailing fractional zeros). */
export function formatMoneyUnits(units) {
  if (typeof units !== 'bigint') throw new TypeError('formatMoneyUnits requires a bigint');
  const sign = units < 0n ? '-' : '';
  const abs = units < 0n ? -units : units;
  const whole = abs / UNIT;
  const frac = (abs % UNIT).toString().padStart(18, '0').replace(/0+$/, '');
  return frac ? `${sign}${whole}.${frac}` : `${sign}${whole}`;
}

/** Absolute difference in scaled bigint units between two decimal strings, or null if either fails to parse. */
export function absDiffUnits(a, b) {
  const ua = typeof a === 'bigint' ? a : parseMoneyUnits(a);
  const ub = typeof b === 'bigint' ? b : parseMoneyUnits(b);
  if (ua === null || ub === null) return null;
  return ua >= ub ? ua - ub : ub - ua;
}

/** Exact equality check (zero tolerance by default, or explicit bigint unit tolerance for displayed rounding). */
export function sameMoneyUnits(a, b, toleranceUnits = 0n) {
  const diff = absDiffUnits(a, b);
  return diff !== null && diff <= toleranceUnits;
}

/** Half-cent tolerance (0.005 USD) for 2-decimal UI display vs full-precision exchange amounts. */
export const HALF_CENT_UNITS = 5n * 10n ** 15n;

/** One-cent unit (0.01 USD). */
export const ONE_CENT_UNITS = 10n ** 16n;

/**
 * Verify a list of `{ label, shown, expected, toleranceUnits? }` exact-amount checks.
 * Never coerces missing/unknown values to zero.
 */
export function verifyExactAmounts(checks) {
  const mismatches = [];
  const results = [];
  for (const check of checks) {
    const shownUnits = check.shown === null || check.shown === undefined ? null : parseMoneyUnits(String(check.shown));
    const expectedUnits = check.expected === null || check.expected === undefined ? null : parseMoneyUnits(String(check.expected));
    const tolerance =
      typeof check.toleranceUnits === 'bigint'
        ? check.toleranceUnits
        : check.toleranceUnits !== undefined && check.toleranceUnits !== null
          ? BigInt(String(check.toleranceUnits))
          : 0n;
    const diff =
      shownUnits !== null && expectedUnits !== null
        ? shownUnits >= expectedUnits
          ? shownUnits - expectedUnits
          : expectedUnits - shownUnits
        : null;
    const ok = diff !== null && diff <= tolerance;
    const entry = {
      label: check.label,
      shown: check.shown === null || check.shown === undefined ? null : String(check.shown),
      expected: check.expected === null || check.expected === undefined ? null : String(check.expected),
      diff: diff === null ? null : formatMoneyUnits(diff),
      tolerance: formatMoneyUnits(tolerance),
      ok,
    };
    results.push(entry);
    if (!ok) mismatches.push(entry);
  }
  return { ok: mismatches.length === 0 && results.length > 0, checks: results, mismatches };
}
