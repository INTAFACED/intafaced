import { grouped } from '../amount.js';

/** An amount drawn as the hero draws it: grouped whole, cents a step down, then the currency. */
export function Amount({ value, decimals = 2, currency }: { value: string; decimals?: number; currency?: string }) {
  const { whole, cents } = grouped(value, decimals);
  return (
    <>
      <span className="app-hero__figure">
        {whole}
        {cents && <span className="app-hero__cents">{cents}</span>}
      </span>
      {currency && <span className="app-hero__cur">{currency}</span>}
    </>
  );
}
