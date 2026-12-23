export interface ConvertPairAsset {
  readonly asset: string;
  readonly maxPerConvert: { readonly amount: string; readonly asset: string } | null;
}

const CASH = new Set([
  'AED',
  'AUD',
  'BRL',
  'CAD',
  'CHF',
  'CNY',
  'CZK',
  'DKK',
  'EUR',
  'GBP',
  'HKD',
  'HUF',
  'IDR',
  'ILS',
  'INR',
  'JPY',
  'KRW',
  'MXN',
  'MYR',
  'NOK',
  'NZD',
  'PHP',
  'PLN',
  'RON',
  'SAR',
  'SEK',
  'SGD',
  'THB',
  'TRY',
  'USD',
  'ZAR',
]);

export const isCashCurrency = (asset: string): boolean => CASH.has(asset);
