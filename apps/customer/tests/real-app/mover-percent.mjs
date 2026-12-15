/**
 * A 24-hour move as Movers writes it beside its arrow (`num.moneyChange` without the sign): a ratio in 18-place units,
 * half-up to 2 places, and "<0.01%" for a move that is not zero but rounds to it. `mover-percent.test.mjs` holds it to the
 * page's own formatter.
 */
export function moverPercent(ratio) {
  const size = ratio < 0n ? -ratio : ratio;
  const step = 10n ** 14n;
  const rounded = (size + step / 2n) / step;
  if (rounded === 0n && size !== 0n) return '<0.01%';
  return `${rounded / 100n}.${(rounded % 100n).toString().padStart(2, '0')}%`;
}
