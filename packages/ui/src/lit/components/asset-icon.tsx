import * as React from 'react';
import { clsx } from 'clsx';
import { CoinArt, hasCoinArt, normalizeCoinKey } from '../../components/coins/coin-art.js';

export type AssetIconProps = Omit<React.HTMLAttributes<HTMLSpanElement>, 'children'> & {
  asset: string;
  size?: 'sm' | 'md' | 'lg';
  label?: string;
};

export const hasAssetArt = hasCoinArt;

export function AssetIcon({ asset, size = 'md', label, className, ...rest }: AssetIconProps) {
  const key = normalizeCoinKey(asset);
  const art = hasCoinArt(asset);
  const named = label ? { role: 'img' as const, 'aria-label': label } : { 'aria-hidden': true as const };
  return (
    <span
      {...rest}
      {...named}
      className={clsx('lit-asset', className)}
      data-slot="asset-icon"
      data-asset={key}
      data-size={size}
      data-fallback={art ? undefined : 'lettered'}
    >
      {art ? <CoinArt asset={asset} className="lit-asset__art" /> : ([...key][0] ?? '?')}
    </span>
  );
}
