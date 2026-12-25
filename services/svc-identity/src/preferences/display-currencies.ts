export function parseDisplayCurrencyList(raw: string | undefined): readonly string[] {
  if (raw === undefined || raw.trim() === '') return [];
  const codes = raw.split(',').map((code) => code.trim().toUpperCase());
  if (codes.some((code) => !/^[A-Z]{3,10}$/.test(code)))
    throw new Error('IDENTITY_DISPLAY_CURRENCIES must be comma-separated currency codes');
  return [...new Set(codes)];
}
