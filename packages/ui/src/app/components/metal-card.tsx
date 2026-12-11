import type { ReactNode } from 'react';
import { BRAND_GEOMETRY } from '../../brand/geometry.generated.js';
import { grouped } from '../amount.js';

/**
 * The wallet as a held object: darker, blacker metal than a panel, the brand mark cut in almost card-wide, flat with
 * no sheen.
 */
export function MetalCard({
  label,
  value,
  currency,
  decimals = 2,
  corner,
  foot,
  hidden = false,
}: {
  label: ReactNode;
  value: string;
  currency: string;
  decimals?: number;
  corner?: ReactNode;
  foot?: ReactNode;
  hidden?: boolean;
}) {
  const { whole, cents } = grouped(value, decimals);
  return (
    <section className={hidden ? 'app-metal app-hidden' : 'app-metal'}>
      <span className="app-metal__engrave" aria-hidden="true">
        <svg viewBox="0 0 1000 1000">
          <path className="app-metal__lip" d={BRAND_GEOMETRY.mark.master} />
          <path className="app-metal__cut" d={BRAND_GEOMETRY.mark.master} />
        </svg>
      </span>
      <div className="app-metal__top">
        <span>{label}</span>
        {corner}
      </div>
      <div className="app-metal__figure app-num app-mask">
        {whole}
        {cents}
        <span className="app-metal__cur">{currency}</span>
      </div>
      {foot !== undefined && <div className="app-metal__foot">{foot}</div>}
    </section>
  );
}
