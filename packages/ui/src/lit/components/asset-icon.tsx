import * as React from 'react';
import { clsx } from 'clsx';
import { coinArt } from '../../components/coins/coin-art.generated.js';

export type AssetIconProps = Omit<React.HTMLAttributes<HTMLSpanElement>, 'children'> & {
  asset: string;
  size?: 'sm' | 'md' | 'lg';
  label?: string;
};

export const hasAssetArt = (asset: string): boolean => asset.trim().toUpperCase() in coinArt;

export function AssetIcon({ asset, size = 'md', label, className, ...rest }: AssetIconProps) {
  const key = asset.trim().toUpperCase();
  const svg = coinArt[key];
  const named = label ? { role: 'img' as const, 'aria-label': label } : { 'aria-hidden': true as const };
  return (
    <span
      {...rest}
      {...named}
      className={clsx('lit-asset', className)}
      data-slot="asset-icon"
      data-asset={key}
      data-size={size}
      data-fallback={svg ? undefined : 'lettered'}
    >
      {svg ? (
        <span className="lit-asset__art" dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        ([...key][0] ?? '?')
      )}
    </span>
  );
}
