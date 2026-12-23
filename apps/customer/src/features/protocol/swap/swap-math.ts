export function formatUnits(units: bigint, decimals: number, places = 6): string {
  const negative = units < 0n;
  const value = negative ? -units : units;
  const scale = 10n ** BigInt(decimals);
  const whole = (value / scale).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = (value % scale).toString().padStart(decimals, '0').slice(0, Math.min(places, decimals)).replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}
