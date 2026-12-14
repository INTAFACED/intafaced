import { direction, fmtPct, type Decimal } from './deps';

export function Pct({ value, places }: { value: Decimal | null | undefined; places?: number }) {
  const dir = direction(value) ?? 'flat';
  const arrow = value == null || dir === 'flat' ? null : dir;
  return (
    <span data-slot="pct" data-direction={dir} data-dir={dir === 'flat' ? undefined : dir} dir="ltr" data-ltr="" className="lt-num">
      {arrow ? (
        <>
          <span className={`lt-arrow lt-arrow-${arrow}`} aria-hidden="true" data-arrow={arrow} />{' '}
        </>
      ) : null}
      {fmtPct(value, { ...(places === undefined ? {} : { places }), signed: !arrow })}
    </span>
  );
}
