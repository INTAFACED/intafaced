import type { ReactNode } from 'react';
import { BRAND_GEOMETRY } from '../../brand/geometry.generated.js';

export function MetalCard({
  label,
  figure,
  unit,
  corner,
  foot,
  hidden = false,
  onPress,
  name,
}: {
  label: ReactNode;
  figure: ReactNode;
  unit?: string;
  corner?: ReactNode;
  foot?: ReactNode;
  hidden?: boolean;
} & ({ onPress: () => void; name: string } | { onPress?: undefined; name?: undefined })) {
  const cls = hidden ? 'app-metal app-hidden' : 'app-metal';
  const inside = (
    <>
      <span className="app-metal__engrave" aria-hidden="true">
        <svg viewBox="0 0 1000 1000">
          <path className="app-metal__lip" d={BRAND_GEOMETRY.mark.master} />
          <path className="app-metal__cut" d={BRAND_GEOMETRY.mark.master} />
        </svg>
      </span>
      <span className="app-metal__top">
        <span>{label}</span>
        {corner}
      </span>
      <span className="app-metal__figure app-num app-mask">
        {figure}
        {unit ? <span className="app-metal__cur">{unit}</span> : null}
      </span>
      {foot !== undefined && <span className="app-metal__foot">{foot}</span>}
    </>
  );
  return onPress ? (
    <button type="button" className={`${cls} app-metal--press`} aria-label={name} aria-haspopup="dialog" onClick={onPress}>
      {inside}
    </button>
  ) : (
    <section className={cls}>{inside}</section>
  );
}
