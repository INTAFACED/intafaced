import type { CSSProperties, ReactNode } from 'react';
import { AssetIcon, Button, HIDDEN_MASK } from '@intafaced/ui/lit';
import { DIRECTION_GLYPH, direction, fmtAmount, fmtPct, UNKNOWN } from '../../../../../data';
import { useBalance, useDeskView } from '../../futures/desk-view';
import { largestOf, percentOfWhole } from './figures';
import { dec, SCALE, ZERO, type Scaled } from '../../../../../data/decimal';
import { wingsCopy } from './wings-copy';

export function Signed({ value, children }: { value: string | null; children: ReactNode }) {
  const way = direction(value);
  return (
    <span className="lt-signed" data-direction={way ?? 'flat'}>
      {way === null || way === 'flat' ? null : `${DIRECTION_GLYPH[way]} `}
      {children}
    </span>
  );
}

export const Change = ({ ratio }: { ratio: string | null }) =>
  ratio === null ? <>{UNKNOWN}</> : <Signed value={ratio}>{fmtPct(ratio.replace(/^-/, ''), { signed: false })}</Signed>;

export function Money({ value, asset }: { value: string | null; asset?: string }) {
  const shown = useBalance();
  if (value === null) return <>{UNKNOWN}</>;
  return <>{shown(`${fmtAmount(value, { places: 2, fixed: true })}${asset ? ` ${asset}` : ''}`)}</>;
}

export function Result({ value }: { value: string | null }) {
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  if (value === null) return <>{UNKNOWN}</>;
  const way = direction(value);
  const text = `${way === 'up' ? '+' : ''}${fmtAmount(value, { places: 2, fixed: true })}`;
  return hideBalances ? <>{shown(text)}</> : <Signed value={value}>{text}</Signed>;
}

export function CoinName({ symbol, asset, children }: { symbol: string; asset?: string; children?: ReactNode }) {
  return (
    <span className="wg-coin">
      <AssetIcon asset={asset ?? symbol.replace(/-.*$/, '')} size="sm" aria-hidden="true" />
      <b>{symbol}</b>
      {children}
    </span>
  );
}

export function MarketKey({ symbol, choose }: { symbol: string; choose: (symbol: string) => void }) {
  const { t } = wingsCopy.useCopy();
  return (
    <Button tone="bare" className="wg-market" aria-label={t('Choose market', { symbol })} onClick={() => choose(symbol)}>
      <CoinName symbol={symbol} />
    </Button>
  );
}

const shareStyle = (share: string): CSSProperties & { '--wg-share': string } => ({ '--wg-share': share });

export function Balance({ long, short }: { long: Scaled; short: Scaled }) {
  return (
    <span className="wg-balance" aria-hidden="true" style={shareStyle(percentOfWhole(long, long + short))}>
      <i />
      <i />
    </span>
  );
}

const FULL_RUNWAY = '0.4';
const WARN_AWAY = (12n * SCALE) / 100n;
export const isNearLiquidation = (away: string) => (dec(away) ?? ZERO) < WARN_AWAY;
export function Runway({ away }: { away: string }) {
  const { hideBalances } = useDeskView();
  const left = dec(away) ?? ZERO;
  if (hideBalances) return null;
  return (
    <span className="wg-runway" aria-hidden="true" data-near={isNearLiquidation(away) ? '' : undefined}>
      <i style={{ inlineSize: percentOfWhole(left, dec(FULL_RUNWAY) ?? ZERO) }} />
    </span>
  );
}

export function ExposureRows({
  rows,
  children,
}: {
  rows: readonly { symbol: string; value: Scaled }[];
  children: (value: Scaled) => ReactNode;
}) {
  const { hideBalances } = useDeskView();
  const most = largestOf(rows.map((row) => row.value));
  const drawn = (value: Scaled) =>
    hideBalances ? {} : { 'data-direction': value < ZERO ? 'down' : 'up', style: shareStyle(percentOfWhole(value, most)) };
  return (
    <ul className="wg-exposure">
      {rows.map((row) => (
        <li key={row.symbol} {...drawn(row.value)}>
          <span className="wg-exposure-name">{row.symbol}</span>
          <i aria-hidden="true" />
          <span className="lt-num">{children(row.value)}</span>
        </li>
      ))}
    </ul>
  );
}

export const OwnBars = (bars: { bars: readonly Bar[]; name: string }) =>
  useDeskView().hideBalances ? <p className="lt-num">{HIDDEN_MASK}</p> : <SignedBars {...bars} />;

export interface Bar {
  key: string;
  label: string;
  value: Scaled | null;
}
export function SignedBars({ bars, name }: { bars: readonly Bar[]; name: string }) {
  const most = largestOf(bars.map((bar) => bar.value ?? ZERO));
  return (
    <ol className="wg-bars" aria-label={name}>
      {bars.map((bar) => (
        <li
          key={bar.key}
          data-direction={bar.value === null ? 'unknown' : bar.value < ZERO ? 'down' : bar.value > ZERO ? 'up' : 'flat'}
          style={shareStyle(percentOfWhole(bar.value ?? ZERO, most))}
        >
          <span className="lit-sr">{bar.label}</span>
        </li>
      ))}
    </ol>
  );
}
