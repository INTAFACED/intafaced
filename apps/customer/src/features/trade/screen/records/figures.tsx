import { SCALE, dec } from '../../../../data/decimal';
import { PLUS, fmtAmount, fmtPct } from '../../../../data/format';
import type { Trend } from '@intafaced/ui/app';
import { recordsCopy } from './records-copy';

export function trendOf(value: string | null | undefined): Trend {
  const parsed = dec(value);
  return parsed === null || parsed === 0n ? undefined : parsed > 0n ? 'gain' : 'loss';
}

/** External: A venue amount in its own asset, two places, the asset named beside it; one the venue didn't give says so. */
export function Amount({ value, asset = 'USDC', signed = false }: { value: string | null | undefined; asset?: string; signed?: boolean }) {
  const { t } = recordsCopy.useCopy();
  if (dec(value) === null) return <span className="rec-unknown">{t('unknown')}</span>;
  const text = fmtAmount(value, { places: 2, fixed: true });
  return (
    <span className="rec-amount">
      {signed && trendOf(value) === 'gain' ? PLUS : ''}
      {text}
      {asset ? <small>{asset}</small> : null}
    </span>
  );
}

export function Percent({ value, signed = false }: { value: string | null | undefined; signed?: boolean }) {
  const { t } = recordsCopy.useCopy();
  if (dec(value) === null) return <span className="rec-unknown">{t('unknown')}</span>;
  return <>{fmtPct(value, { signed })}</>;
}

/** External: A short bar for a fraction between 0 and 1, drawn beside the figure that says it. */
export function Meter({ value, tone }: { value: string | null; tone?: 'warn' | 'loss' }) {
  const parsed = dec(value);
  if (parsed === null) return null;
  const permille = parsed <= 0n ? 0n : parsed >= SCALE ? 1000n : (parsed * 1000n) / SCALE;
  return (
    <span className="rec-meter" data-tone={tone} aria-hidden="true">
      <i style={{ inlineSize: `${Number(permille) / 10}%` }} />
    </span>
  );
}
