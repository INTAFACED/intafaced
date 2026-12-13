import type { ReactNode } from 'react';
import { BRAND_GEOMETRY } from '../../brand/geometry.generated.js';

export function MetalCard({
  label,
  figure,
  unit,
  corner,
  foot,
  hidden = false,
}: {
  label: ReactNode;
  figure: string;
  unit?: string;
  corner?: ReactNode;
  foot?: ReactNode;
  hidden?: boolean;
}) {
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
        {figure}
        {unit ? <span className="app-metal__cur">{unit}</span> : null}
      </div>
      {foot !== undefined && <div className="app-metal__foot">{foot}</div>}
    </section>
  );
}
