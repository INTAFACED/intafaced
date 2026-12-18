import { besideArrow, direction, fmtPct, type Decimal } from './deps';

export function Pct({ value, places }: { value: Decimal | null | undefined; places?: number }) {
  const dir = direction(value) ?? 'flat';
  const arrow = value == null || dir === 'flat' ? null : dir;
  const raw = fmtPct(value, { ...(places === undefined ? {} : { places }), signed: !arrow });
  return (
    <span
      data-slot="pct"
      data-direction={dir}
      data-dir={dir === 'flat' ? undefined : dir}
      dir="ltr"
      data-ltr=""
      className={dir === 'flat' ? 'app-num' : dir === 'up' ? 'app-num app-gain' : 'app-num app-down'}
    >
      {arrow ? (
        <>
          <span aria-hidden="true" data-arrow={arrow}>
            {arrow === 'up' ? '▲' : '▼'}
          </span>{' '}
        </>
      ) : null}
      {arrow ? besideArrow(raw) : raw}
    </span>
  );
}
