/** The code carries up to twelve whole digits. Never pronounce a rounded or incomplete price. */
const small = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];
function words(n: bigint): string {
  if (n < 12n) return small[Number(n)]!;
  if (n < 20n) return words(n - 10n) + ' belas';
  for (const [size, unit, one] of [
    [1_000_000_000n, 'miliar', 'satu miliar'],
    [1_000_000n, 'juta', 'sejuta'],
    [1_000n, 'ribu', 'seribu'],
    [100n, 'ratus', 'seratus'],
    [10n, 'puluh', 'sepuluh'],
  ] as const) {
    if (n < size) continue;
    const count = n / size,
      rest = n % size;
    return (count === 1n ? one : words(count) + ' ' + unit) + (rest ? ' ' + words(rest) : '');
  }
  return '';
}
export function received(minor: string): string | null {
  if (!/^[1-9]\d{0,11}$/.test(minor)) return null;
  const text = words(BigInt(minor));
  return text[0]!.toUpperCase() + text.slice(1) + ' rupiah diterima';
}
