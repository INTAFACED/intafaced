import { SCALE, dec } from '../../../../data/decimal';
import { PLUS } from '../../../../data/format';
import { num } from '../../../../data/figures';
import { recordsCopy } from './records-copy';

export type Gain = 'gain' | 'loss' | undefined;

export function trendOf(value: string | null | undefined): Gain {
  const parsed = dec(value);
  return parsed === null || parsed === 0n ? undefined : parsed > 0n ? 'gain' : 'loss';
}

/** External: Two places with thousands marks, a plus on a gain when asked: the one way the records rooms write a venue amount. */
export function centsText(value: string, signed = false): string {
  return `${signed && trendOf(value) === 'gain' ? PLUS : ''}${num.cents(value)}`;
}

/** External: The coin a balance is in. A venue names the futures side of a coin "USDC-PERP"; the money itself is USDC. */
export const unitOf = (asset: string) => asset.replace(/-PERP$/, '');

/** External: A venue amount in its own asset, two places, the asset named beside it; one the venue didn't give says so. */
export function Amount({
  value,
  asset = 'USDC',
  signed = false,
  metric,
}: {
  value: string | null | undefined;
  asset?: string;
  signed?: boolean;
  metric?: string;
}) {
  const { t } = recordsCopy.useCopy();
  if (value === null || value === undefined || dec(value) === null)
    return (
      <span className="rec-unknown" data-metric={metric}>
        {t('unknown')}
      </span>
    );
  return (
    <span className="rec-amount" data-metric={metric}>
      {centsText(value, signed)}
      {asset ? <small>{unitOf(asset)}</small> : null}
    </span>
  );
}

export function Percent({ value, signed = false }: { value: string | null | undefined; signed?: boolean }) {
  const { t } = recordsCopy.useCopy();
  if (value === null || value === undefined || dec(value) === null) return <span className="rec-unknown">{t('unknown')}</span>;
  return <>{signed ? num.percent(value) : num.share(value)}</>;
}

/** External: The words for a figure nobody reported, in the records rooms' own muted style. */
export function Unknown() {
  const { t } = recordsCopy.useCopy();
  return <span className="rec-unknown">{t('unknown')}</span>;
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
